-- Settings Phase 3 — Stage 2/6: Leave Types Management & Default Probation Days
-- 100% additive migration: only adds columns with safe defaults preserving existing behavior.

ALTER TABLE "leave_types"
  ADD COLUMN IF NOT EXISTS "isPaid" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "description" VARCHAR(250),
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill isPaid = false for unpaid leave types (case-insensitive)
UPDATE "leave_types"
SET "isPaid" = false
WHERE LOWER("name") LIKE '%không lương%'
   OR LOWER("name") LIKE '%khong luong%'
   OR LOWER("name") LIKE '%unpaid%';

-- Backfill sequential sortOrder (0, 1, 2...) preserving current alphabetical order
WITH ordered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "name" ASC, "id" ASC) - 1 AS rn
  FROM "leave_types"
)
UPDATE "leave_types" lt
SET "sortOrder" = ordered.rn
FROM ordered
WHERE lt."id" = ordered."id";

ALTER TABLE "company_settings"
  ADD COLUMN IF NOT EXISTS "defaultProbationDays" INTEGER NOT NULL DEFAULT 20;
