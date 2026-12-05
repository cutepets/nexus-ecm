-- Payroll Phase 3 (Supplement): Multi-line adjustments on Payslip
-- Supports multiple OTHER_BONUS, OTHER_PENALTY, and SALARY_ADVANCE lines per payslip,
-- with idempotent backfill from legacy single-value totals and cleanup of legacy payslip_inputs.

-- CreateEnum
CREATE TYPE "PayslipLineItemType" AS ENUM ('OTHER_BONUS', 'OTHER_PENALTY', 'SALARY_ADVANCE');

-- CreateTable
CREATE TABLE "payslip_line_items" (
    "id" TEXT NOT NULL,
    "payslip_id" TEXT NOT NULL,
    "type" "PayslipLineItemType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" VARCHAR(500),
    "advance_date" DATE,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_line_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payslip_line_items_amount_positive_chk" CHECK ("amount" > 0),
    CONSTRAINT "payslip_line_items_reason_required_chk" CHECK (
        (
            "type" IN ('OTHER_BONUS'::"PayslipLineItemType", 'OTHER_PENALTY'::"PayslipLineItemType")
            AND "reason" IS NOT NULL
            AND length(btrim("reason")) > 0
        )
        OR ("type" = 'SALARY_ADVANCE'::"PayslipLineItemType")
    ),
    CONSTRAINT "payslip_line_items_advance_date_required_chk" CHECK (
        (
            "type" = 'SALARY_ADVANCE'::"PayslipLineItemType"
            AND "advance_date" IS NOT NULL
        )
        OR ("type" IN ('OTHER_BONUS'::"PayslipLineItemType", 'OTHER_PENALTY'::"PayslipLineItemType"))
    )
);

-- CreateIndex
CREATE INDEX "payslip_line_items_payslip_id_type_idx" ON "payslip_line_items"("payslip_id", "type");

-- CreateIndex
CREATE INDEX "payslip_line_items_payslip_id_sort_order_created_at_idx" ON "payslip_line_items"("payslip_id", "sort_order", "created_at");

-- AddForeignKey
ALTER TABLE "payslip_line_items" ADD CONSTRAINT "payslip_line_items_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_line_items" ADD CONSTRAINT "payslip_line_items_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_line_items" ADD CONSTRAINT "payslip_line_items_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Idempotent Backfill 1: legacy payslips.otherBonus > 0 -> 1 OTHER_BONUS line item
INSERT INTO "payslip_line_items" (
    "id",
    "payslip_id",
    "type",
    "amount",
    "reason",
    "advance_date",
    "sort_order",
    "created_by_id",
    "updated_by_id",
    "created_at",
    "updated_at"
)
SELECT
    'pli_ob_' || md5(p."id"),
    p."id",
    'OTHER_BONUS'::"PayslipLineItemType",
    GREATEST(1, ROUND(p."otherBonus")::integer),
    LEFT(COALESCE(NULLIF(btrim(pi."reason"), ''), 'Thưởng khác'), 500),
    NULL,
    0,
    pi."updatedById",
    pi."updatedById",
    COALESCE(pi."createdAt", p."updatedAt", CURRENT_TIMESTAMP),
    COALESCE(pi."updatedAt", p."updatedAt", CURRENT_TIMESTAMP)
FROM "payslips" AS p
LEFT JOIN "payslip_inputs" AS pi
    ON pi."payslipId" = p."id"
    AND pi."fieldKey" = 'otherBonus'
WHERE p."otherBonus" > 0
  AND NOT EXISTS (
      SELECT 1
      FROM "payslip_line_items" AS li
      WHERE li."payslip_id" = p."id"
        AND li."type" = 'OTHER_BONUS'::"PayslipLineItemType"
  )
ON CONFLICT ("id") DO NOTHING;

-- Idempotent Backfill 2: legacy payslips.otherDeduction > 0 -> 1 OTHER_PENALTY line item
INSERT INTO "payslip_line_items" (
    "id",
    "payslip_id",
    "type",
    "amount",
    "reason",
    "advance_date",
    "sort_order",
    "created_by_id",
    "updated_by_id",
    "created_at",
    "updated_at"
)
SELECT
    'pli_op_' || md5(p."id"),
    p."id",
    'OTHER_PENALTY'::"PayslipLineItemType",
    GREATEST(1, ROUND(p."otherDeduction")::integer),
    LEFT(COALESCE(NULLIF(btrim(pi."reason"), ''), 'Phạt khác'), 500),
    NULL,
    0,
    pi."updatedById",
    pi."updatedById",
    COALESCE(pi."createdAt", p."updatedAt", CURRENT_TIMESTAMP),
    COALESCE(pi."updatedAt", p."updatedAt", CURRENT_TIMESTAMP)
FROM "payslips" AS p
LEFT JOIN "payslip_inputs" AS pi
    ON pi."payslipId" = p."id"
    AND pi."fieldKey" = 'otherDeduction'
WHERE p."otherDeduction" > 0
  AND NOT EXISTS (
      SELECT 1
      FROM "payslip_line_items" AS li
      WHERE li."payslip_id" = p."id"
        AND li."type" = 'OTHER_PENALTY'::"PayslipLineItemType"
  )
ON CONFLICT ("id") DO NOTHING;

-- Idempotent Backfill 3: legacy payslips.advanceDeduction > 0 -> 1 SALARY_ADVANCE line item
INSERT INTO "payslip_line_items" (
    "id",
    "payslip_id",
    "type",
    "amount",
    "reason",
    "advance_date",
    "sort_order",
    "created_by_id",
    "updated_by_id",
    "created_at",
    "updated_at"
)
SELECT
    'pli_sa_' || md5(p."id"),
    p."id",
    'SALARY_ADVANCE'::"PayslipLineItemType",
    GREATEST(1, ROUND(p."advanceDeduction")::integer),
    LEFT(NULLIF(btrim(pi."reason"), ''), 500),
    CASE
        WHEN to_char(p."updatedAt" AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') = p."payrollMonth"
            THEN (p."updatedAt" AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        ELSE to_date(p."payrollMonth" || '-01', 'YYYY-MM-DD')
    END,
    0,
    pi."updatedById",
    pi."updatedById",
    COALESCE(pi."createdAt", p."updatedAt", CURRENT_TIMESTAMP),
    COALESCE(pi."updatedAt", p."updatedAt", CURRENT_TIMESTAMP)
FROM "payslips" AS p
LEFT JOIN "payslip_inputs" AS pi
    ON pi."payslipId" = p."id"
    AND pi."fieldKey" = 'advanceDeduction'
WHERE p."advanceDeduction" > 0
  AND NOT EXISTS (
      SELECT 1
      FROM "payslip_line_items" AS li
      WHERE li."payslip_id" = p."id"
        AND li."type" = 'SALARY_ADVANCE'::"PayslipLineItemType"
  )
ON CONFLICT ("id") DO NOTHING;

-- Cleanup legacy single-value payslip_inputs rows for these 3 fields so payslip_line_items
-- is the single source of truth on recalculation.
DELETE FROM "payslip_inputs"
WHERE "fieldKey" IN ('otherBonus', 'otherDeduction', 'advanceDeduction');
