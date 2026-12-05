-- =============================================================================
-- Migration #99: Settings Phase 2 — EmploymentTypePolicy, CompanyHoliday,
-- CutoffReminderDispatch & additive columns on company_settings,
-- timesheet_entries, and payslips (100% Additive, Zero Data Loss)
-- =============================================================================

-- 1. Create Phase 2 Enums
CREATE TYPE "GracePeriodMode" AS ENUM ('PER_SHIFT', 'MONTHLY_POOL');
CREATE TYPE "GraceExcessRule" AS ENUM ('EXCESS_ONLY', 'FULL_MINUTES');
CREATE TYPE "PenaltyCalculationMode" AS ENUM ('PER_MINUTE', 'FIXED_PER_OCCURRENCE');
CREATE TYPE "SocialInsuranceBaseMode" AS ENUM ('COMPENSATION_SI_SALARY', 'BASE_SALARY', 'FIXED_AMOUNT');
CREATE TYPE "CutoffMonthTarget" AS ENUM ('SAME_MONTH', 'NEXT_MONTH');
CREATE TYPE "CutoffReminderKind" AS ENUM ('TIMESHEET_UPCOMING', 'TIMESHEET_OVERDUE', 'PAYROLL_UPCOMING', 'PAYROLL_OVERDUE');

-- 2. Create company_holidays table
CREATE TABLE "company_holidays" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "year" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "isRecurringAnnual" BOOLEAN NOT NULL DEFAULT false,
    "isPaidForFullTime" BOOLEAN NOT NULL DEFAULT true,
    "isPaidForPartTime" BOOLEAN NOT NULL DEFAULT false,
    "bonusPercent" DECIMAL(6,2) NOT NULL DEFAULT 200.00,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "note" VARCHAR(250),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_holidays_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "company_holidays_date_key" ON "company_holidays"("date");
CREATE INDEX "company_holidays_year_isActive_date_idx" ON "company_holidays"("year", "isActive", "date");

ALTER TABLE "company_holidays"
  ADD CONSTRAINT "company_holidays_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "company_holidays"
  ADD CONSTRAINT "company_holidays_updatedById_fkey"
  FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Create employment_type_policies table
CREATE TABLE "employment_type_policies" (
    "id" TEXT NOT NULL,
    "employmentType" "EmploymentType" NOT NULL,

    -- Group A: Attendance & work-unit rules
    "workUnitMode" "WorkUnitMode" NOT NULL DEFAULT 'DAILY',
    "standardHoursPerDay" DECIMAL(5,2) NOT NULL DEFAULT 5.00,
    "minBillableMinutesPerShift" INTEGER NOT NULL DEFAULT 0,
    "graceMode" "GracePeriodMode" NOT NULL DEFAULT 'PER_SHIFT',
    "graceExcessRule" "GraceExcessRule" NOT NULL DEFAULT 'EXCESS_ONLY',
    "lateGraceMinutesPerShift" INTEGER NOT NULL DEFAULT 0,
    "earlyLeaveGraceMinutesPerShift" INTEGER NOT NULL DEFAULT 0,
    "monthlyGracePoolMinutes" INTEGER NOT NULL DEFAULT 0,
    "monthlyGraceIncludesEarlyLeave" BOOLEAN NOT NULL DEFAULT true,
    "workRoundingStepMinutes" INTEGER NOT NULL DEFAULT 0,
    "workRoundingMode" "PayrollRoundingMode" NOT NULL DEFAULT 'NEAREST',
    "overtimeTriggerMinutes" INTEGER NOT NULL DEFAULT 15,

    -- Group B: Payroll, OT, probation & attendance bonus
    "weekdayOtMultiplier" DECIMAL(5,2) NOT NULL DEFAULT 1.50,
    "weekendOtMultiplier" DECIMAL(5,2) NOT NULL DEFAULT 2.00,
    "holidayOtMultiplier" DECIMAL(5,2) NOT NULL DEFAULT 3.00,
    "roundingUnit" INTEGER NOT NULL DEFAULT 1000,
    "roundingMode" "PayrollRoundingMode" NOT NULL DEFAULT 'NEAREST',
    "probationRate" DECIMAL(5,2) NOT NULL DEFAULT 80.00,
    "probationAppliesToAllowances" BOOLEAN NOT NULL DEFAULT true,
    "attendanceBonusAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "allowedOffDaysPerMonth" INTEGER NOT NULL DEFAULT 2,
    "minShiftRatioForAttendanceDay" DECIMAL(4,2) NOT NULL DEFAULT 0.50,
    "minMonthlyHoursForBonus" DECIMAL(6,2),
    "noWeekendOffCondition" BOOLEAN NOT NULL DEFAULT true,
    "approvedLeaveOnScheduledWeekendLosesBonus" BOOLEAN NOT NULL DEFAULT true,

    -- Group C: Social insurance
    "socialInsuranceDefaultEnabled" BOOLEAN NOT NULL DEFAULT false,
    "socialInsuranceEmployeeRate" DECIMAL(5,2) NOT NULL DEFAULT 10.50,
    "socialInsuranceEmployerRate" DECIMAL(5,2) NOT NULL DEFAULT 21.50,
    "socialInsuranceBaseMode" "SocialInsuranceBaseMode" NOT NULL DEFAULT 'COMPENSATION_SI_SALARY',
    "socialInsuranceFixedBase" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "socialInsuranceApplyProbation" BOOLEAN NOT NULL DEFAULT true,
    "socialInsuranceMinMonthlyHours" DECIMAL(6,2),

    -- Group D: Attendance penalties
    "latePenaltyMode" "PenaltyCalculationMode" NOT NULL DEFAULT 'PER_MINUTE',
    "latePenaltyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "latePenaltyMaxPerShift" DECIMAL(18,2),
    "earlyLeavePenaltyMode" "PenaltyCalculationMode" NOT NULL DEFAULT 'PER_MINUTE',
    "earlyLeavePenaltyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "earlyLeavePenaltyMaxPerShift" DECIMAL(18,2),
    "missingPunchPenalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "freeMissingPunchesPerMonth" INTEGER NOT NULL DEFAULT 0,

    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_type_policies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "employment_type_policies_employmentType_key" ON "employment_type_policies"("employmentType");

ALTER TABLE "employment_type_policies"
  ADD CONSTRAINT "employment_type_policies_updatedById_fkey"
  FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Create cutoff_reminder_dispatches table (reminders only, zero autoLock)
CREATE TABLE "cutoff_reminder_dispatches" (
    "id" TEXT NOT NULL,
    "kind" "CutoffReminderKind" NOT NULL,
    "targetMonth" VARCHAR(7) NOT NULL,
    "triggerDate" DATE NOT NULL,
    "recipientCount" INTEGER NOT NULL DEFAULT 0,
    "metadata" JSONB,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cutoff_reminder_dispatches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cutoff_reminder_dispatches_kind_targetMonth_triggerDate_key"
  ON "cutoff_reminder_dispatches"("kind", "targetMonth", "triggerDate");
CREATE INDEX "cutoff_reminder_dispatches_targetMonth_kind_idx"
  ON "cutoff_reminder_dispatches"("targetMonth", "kind");

-- 5. Additive columns on company_settings
ALTER TABLE "company_settings"
  ADD COLUMN "taxCode" VARCHAR(32),
  ADD COLUMN "address" VARCHAR(300),
  ADD COLUMN "phone" VARCHAR(32),
  ADD COLUMN "email" VARCHAR(120),
  ADD COLUMN "standardWorkWeekdays" INTEGER[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
  ADD COLUMN "weekendDays" INTEGER[] NOT NULL DEFAULT ARRAY[0, 6]::INTEGER[],
  ADD COLUMN "timesheetCutoffDay" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "timesheetCutoffTarget" "CutoffMonthTarget" NOT NULL DEFAULT 'NEXT_MONTH',
  ADD COLUMN "timesheetRemindEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "timesheetRemindDaysBefore" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "timesheetOverdueRemindEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "payrollCutoffTarget" "CutoffMonthTarget" NOT NULL DEFAULT 'NEXT_MONTH',
  ADD COLUMN "payrollRemindEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "payrollRemindDaysBefore" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "payrollOverdueRemindEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "payrollEmployeeConfirmDays" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "showCompanyTaxOnPayslip" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "payslipFooterNote" VARCHAR(500);

-- 6. Additive columns on timesheet_entries
ALTER TABLE "timesheet_entries"
  ADD COLUMN "effectiveLateMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "effectiveEarlyLeaveMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "earlyLeavePenalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "isHoliday" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "holidayBonusPercent" DECIMAL(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN "isPaidHoliday" BOOLEAN NOT NULL DEFAULT false;

-- 7. Additive columns on payslips
ALTER TABLE "payslips"
  ADD COLUMN "holidayBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "earlyLeaveMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "earlyLeavePenalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "socialInsuranceEmployerAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "gracePoolSummary" JSONB,
  ADD COLUMN "policySnapshot" JSONB;

-- =============================================================================
-- 8. IDEMPOTENT BACKFILL (Zero Monetary Drift on Existing Payslips)
-- =============================================================================

-- 8a. Backfill FULL_TIME & PART_TIME policies from existing company_settings & payroll_settings
INSERT INTO "employment_type_policies" (
  "id",
  "employmentType",
  "workUnitMode",
  "standardHoursPerDay",
  "minBillableMinutesPerShift",
  "graceMode",
  "graceExcessRule",
  "lateGraceMinutesPerShift",
  "earlyLeaveGraceMinutesPerShift",
  "monthlyGracePoolMinutes",
  "monthlyGraceIncludesEarlyLeave",
  "workRoundingStepMinutes",
  "workRoundingMode",
  "overtimeTriggerMinutes",
  "weekdayOtMultiplier",
  "weekendOtMultiplier",
  "holidayOtMultiplier",
  "roundingUnit",
  "roundingMode",
  "probationRate",
  "probationAppliesToAllowances",
  "attendanceBonusAmount",
  "allowedOffDaysPerMonth",
  "minShiftRatioForAttendanceDay",
  "minMonthlyHoursForBonus",
  "noWeekendOffCondition",
  "approvedLeaveOnScheduledWeekendLosesBonus",
  "socialInsuranceDefaultEnabled",
  "socialInsuranceEmployeeRate",
  "socialInsuranceEmployerRate",
  "socialInsuranceBaseMode",
  "socialInsuranceFixedBase",
  "socialInsuranceApplyProbation",
  "socialInsuranceMinMonthlyHours",
  "latePenaltyMode",
  "latePenaltyAmount",
  "latePenaltyMaxPerShift",
  "earlyLeavePenaltyMode",
  "earlyLeavePenaltyAmount",
  "earlyLeavePenaltyMaxPerShift",
  "missingPunchPenalty",
  "freeMissingPunchesPerMonth",
  "createdAt",
  "updatedAt"
)
SELECT
  'policy_full_time',
  'FULL_TIME'::"EmploymentType",
  'DAILY'::"WorkUnitMode",
  COALESCE(ps."defaultHoursPerWorkUnit", 5.00),
  0,
  'PER_SHIFT'::"GracePeriodMode",
  'EXCESS_ONLY'::"GraceExcessRule",
  0,
  0,
  0,
  true,
  0,
  'NEAREST'::"PayrollRoundingMode",
  COALESCE(cs."overtimeTriggerMinutes", 15),
  COALESCE(ps."weekdayOtMultiplier", 1.50),
  COALESCE(ps."weekendOtMultiplier", 2.00),
  COALESCE(ps."holidayOtMultiplier", 3.00),
  COALESCE(ps."roundingUnit", 1000),
  COALESCE(ps."roundingMode", 'NEAREST'::"PayrollRoundingMode"),
  COALESCE(ps."probationRate", 80.00),
  COALESCE(ps."probationAppliesToAllowances", true),
  COALESCE(ps."fullTimeAttendanceBonus", 0),
  COALESCE(ps."fullTimeAllowedOffDays", 2),
  COALESCE(ps."fullTimeMinShiftRatioForAttendanceDay", 0.50),
  NULL,
  COALESCE(ps."noWeekendOffCondition", true),
  COALESCE(ps."approvedLeaveOnScheduledWeekendLosesBonus", true),
  true,
  COALESCE(ps."socialInsuranceRate", 10.50),
  21.50,
  'COMPENSATION_SI_SALARY'::"SocialInsuranceBaseMode",
  0,
  true,
  NULL,
  'PER_MINUTE'::"PenaltyCalculationMode",
  COALESCE(cs."latePenaltyPerMinute", 0),
  NULL,
  'PER_MINUTE'::"PenaltyCalculationMode",
  0,
  NULL,
  COALESCE(cs."missingPunchPenalty", 0),
  0,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM (SELECT 1) AS _one
LEFT JOIN "company_settings" cs ON cs."id" = 'default'
LEFT JOIN "payroll_settings" ps ON ps."id" = 'default'
ON CONFLICT ("employmentType") DO NOTHING;

INSERT INTO "employment_type_policies" (
  "id",
  "employmentType",
  "workUnitMode",
  "standardHoursPerDay",
  "minBillableMinutesPerShift",
  "graceMode",
  "graceExcessRule",
  "lateGraceMinutesPerShift",
  "earlyLeaveGraceMinutesPerShift",
  "monthlyGracePoolMinutes",
  "monthlyGraceIncludesEarlyLeave",
  "workRoundingStepMinutes",
  "workRoundingMode",
  "overtimeTriggerMinutes",
  "weekdayOtMultiplier",
  "weekendOtMultiplier",
  "holidayOtMultiplier",
  "roundingUnit",
  "roundingMode",
  "probationRate",
  "probationAppliesToAllowances",
  "attendanceBonusAmount",
  "allowedOffDaysPerMonth",
  "minShiftRatioForAttendanceDay",
  "minMonthlyHoursForBonus",
  "noWeekendOffCondition",
  "approvedLeaveOnScheduledWeekendLosesBonus",
  "socialInsuranceDefaultEnabled",
  "socialInsuranceEmployeeRate",
  "socialInsuranceEmployerRate",
  "socialInsuranceBaseMode",
  "socialInsuranceFixedBase",
  "socialInsuranceApplyProbation",
  "socialInsuranceMinMonthlyHours",
  "latePenaltyMode",
  "latePenaltyAmount",
  "latePenaltyMaxPerShift",
  "earlyLeavePenaltyMode",
  "earlyLeavePenaltyAmount",
  "earlyLeavePenaltyMaxPerShift",
  "missingPunchPenalty",
  "freeMissingPunchesPerMonth",
  "createdAt",
  "updatedAt"
)
SELECT
  'policy_part_time',
  'PART_TIME'::"EmploymentType",
  'HOURLY'::"WorkUnitMode",
  COALESCE(ps."partTimeStandardHoursPerDay", 4.00),
  0,
  'PER_SHIFT'::"GracePeriodMode",
  'EXCESS_ONLY'::"GraceExcessRule",
  0,
  0,
  0,
  true,
  0,
  'NEAREST'::"PayrollRoundingMode",
  COALESCE(cs."overtimeTriggerMinutes", 15),
  COALESCE(ps."weekdayOtMultiplier", 1.50),
  COALESCE(ps."weekendOtMultiplier", 2.00),
  COALESCE(ps."holidayOtMultiplier", 3.00),
  COALESCE(ps."roundingUnit", 1000),
  COALESCE(ps."roundingMode", 'NEAREST'::"PayrollRoundingMode"),
  COALESCE(ps."probationRate", 80.00),
  COALESCE(ps."probationAppliesToAllowances", true),
  COALESCE(ps."partTimeAttendanceBonus", 0),
  0,
  0.50,
  NULL,
  COALESCE(ps."noWeekendOffCondition", true),
  COALESCE(ps."approvedLeaveOnScheduledWeekendLosesBonus", true),
  false,
  COALESCE(ps."socialInsuranceRate", 10.50),
  21.50,
  'COMPENSATION_SI_SALARY'::"SocialInsuranceBaseMode",
  0,
  true,
  NULL,
  'PER_MINUTE'::"PenaltyCalculationMode",
  COALESCE(cs."latePenaltyPerMinute", 0),
  NULL,
  'PER_MINUTE'::"PenaltyCalculationMode",
  0,
  NULL,
  COALESCE(cs."missingPunchPenalty", 0),
  0,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM (SELECT 1) AS _one
LEFT JOIN "company_settings" cs ON cs."id" = 'default'
LEFT JOIN "payroll_settings" ps ON ps."id" = 'default'
ON CONFLICT ("employmentType") DO NOTHING;

-- 8b. Seed 10 Vietnamese public holidays for 2026 (bonusPercent = 200.00 additive, isPaidForFullTime = true)
INSERT INTO "company_holidays" (
  "id", "date", "year", "name", "isRecurringAnnual", "isPaidForFullTime", "isPaidForPartTime", "bonusPercent", "isActive", "createdAt", "updatedAt"
) VALUES
  ('holiday_2026_01_01', DATE '2026-01-01', 2026, 'Tết Dương lịch', true, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_02_16', DATE '2026-02-16', 2026, 'Tết Nguyên đán (29 Tết)', false, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_02_17', DATE '2026-02-17', 2026, 'Tết Nguyên đán (Mùng 1)', false, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_02_18', DATE '2026-02-18', 2026, 'Tết Nguyên đán (Mùng 2)', false, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_02_19', DATE '2026-02-19', 2026, 'Tết Nguyên đán (Mùng 3)', false, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_02_20', DATE '2026-02-20', 2026, 'Tết Nguyên đán (Mùng 4)', false, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_04_26', DATE '2026-04-26', 2026, 'Giỗ Tổ Hùng Vương', false, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_04_30', DATE '2026-04-30', 2026, 'Ngày Giải phóng miền Nam', true, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_05_01', DATE '2026-05-01', 2026, 'Ngày Quốc tế Lao động', true, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('holiday_2026_09_02', DATE '2026-09-02', 2026, 'Ngày Quốc khánh', true, true, false, 200.00, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("date") DO NOTHING;

-- 8c. Backfill effective late/early minutes on existing timesheet_entries
UPDATE "timesheet_entries"
SET
  "effectiveLateMinutes" = "lateMinutes",
  "effectiveEarlyLeaveMinutes" = "earlyLeaveMinutes";

-- 8d. Freeze policySnapshot on already finalized payslips (PENDING_CONFIRM / PAID) without changing any monetary values
UPDATE "payslips" p
SET "policySnapshot" = jsonb_build_object(
  'backfilledByMigration', '20261205120000_settings_phase2_policies_holidays_cutoffs',
  'employmentType', p."employmentTypeSnapshot"::text,
  'standardWorkWeekdays', COALESCE(cs."standardWorkWeekdays", ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[]),
  'weekendDays', COALESCE(cs."weekendDays", ARRAY[0, 6]::INTEGER[]),
  'policy', to_jsonb(etp),
  'holidays', '[]'::jsonb
)
FROM "employment_type_policies" etp
LEFT JOIN "company_settings" cs ON cs."id" = 'default'
WHERE p."employmentTypeSnapshot" = etp."employmentType"
  AND p."status" IN ('PENDING_CONFIRM'::"PayslipStatus", 'PAID'::"PayslipStatus")
  AND p."policySnapshot" IS NULL;
