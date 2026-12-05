-- Payroll Phase 2: Reward & Penalty Reason Templates (RewardPenaltyReason)
-- Creates reward_penalty_reasons catalog table, links optional reason_id on reward_penalty_slips,
-- enforces case-insensitive trimmed uniqueness per type, and idempotently seeds default reasons.

-- CreateTable
CREATE TABLE "reward_penalty_reasons" (
    "id" TEXT NOT NULL,
    "type" "RewardPenaltyType" NOT NULL,
    "label" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_penalty_reasons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reward_penalty_reasons_label_not_blank_check" CHECK (length(btrim("label")) > 0)
);

-- CreateIndex
CREATE INDEX "reward_penalty_reasons_type_is_active_sort_order_created_at_idx"
    ON "reward_penalty_reasons"("type", "is_active", "sort_order", "created_at");

-- CreateIndex (case-insensitive trimmed unique per type)
CREATE UNIQUE INDEX "reward_penalty_reasons_type_label_norm_key"
    ON "reward_penalty_reasons" ("type", lower(btrim("label")));

-- AddForeignKey
ALTER TABLE "reward_penalty_reasons"
    ADD CONSTRAINT "reward_penalty_reasons_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_reasons"
    ADD CONSTRAINT "reward_penalty_reasons_updated_by_id_fkey"
    FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: add optional reason_id on reward_penalty_slips
ALTER TABLE "reward_penalty_slips" ADD COLUMN "reason_id" TEXT;

-- CreateIndex
CREATE INDEX "reward_penalty_slips_reason_id_idx" ON "reward_penalty_slips"("reason_id");

-- AddForeignKey
ALTER TABLE "reward_penalty_slips"
    ADD CONSTRAINT "reward_penalty_slips_reason_id_fkey"
    FOREIGN KEY ("reason_id") REFERENCES "reward_penalty_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Idempotent seed of default reason templates (never overwrites existing rows)
WITH defaults("type", "label", "sort_order") AS (
  VALUES
    -- POINT_BONUS — Thưởng điểm
    ('POINT_BONUS'::"RewardPenaltyType", 'Đạt mốc KPI doanh số tháng', 0),
    ('POINT_BONUS'::"RewardPenaltyType", 'Nhận đánh giá 5 sao từ khách hàng', 1),
    ('POINT_BONUS'::"RewardPenaltyType", 'Hoàn thành xuất sắc chiến dịch bán hàng', 2),
    ('POINT_BONUS'::"RewardPenaltyType", 'Hỗ trợ nhận ca / tăng ca đột xuất', 3),

    -- OTHER_BONUS — Thưởng khác
    ('OTHER_BONUS'::"RewardPenaltyType", 'Thưởng sáng kiến cải tiến quy trình', 0),
    ('OTHER_BONUS'::"RewardPenaltyType", 'Thưởng giới thiệu nhân sự thành công', 1),
    ('OTHER_BONUS'::"RewardPenaltyType", 'Thưởng hỗ trợ chi nhánh khác', 2),

    -- WORK_PENALTY — Phạt công việc
    ('WORK_PENALTY'::"RewardPenaltyType", 'Đi muộn / về sớm quá số lần quy định', 0),
    ('WORK_PENALTY'::"RewardPenaltyType", 'Không tuân thủ quy trình đón tiếp và phục vụ khách', 1),
    ('WORK_PENALTY'::"RewardPenaltyType", 'Quên chấm công không báo cáo đúng hạn', 2),
    ('WORK_PENALTY'::"RewardPenaltyType", 'Sai sót kiểm kê / vệ sinh khu vực làm việc', 3),

    -- DAMAGE_SHIP_COMPENSATION — Đền hàng/ship
    ('DAMAGE_SHIP_COMPENSATION'::"RewardPenaltyType", 'Đền bù hàng hỏng / vỡ do thao tác sai', 0),
    ('DAMAGE_SHIP_COMPENSATION'::"RewardPenaltyType", 'Đền bù chi phí ship gửi nhầm / thiếu hàng', 1),
    ('DAMAGE_SHIP_COMPENSATION'::"RewardPenaltyType", 'Thất thoát hàng hóa khi kiểm kho', 2),
    ('DAMAGE_SHIP_COMPENSATION'::"RewardPenaltyType", 'Giao nhầm sản phẩm phát sinh chi phí đổi trả', 3),

    -- OTHER_DEDUCTION — Trừ khác
    ('OTHER_DEDUCTION'::"RewardPenaltyType", 'Thu hồi tạm ứng / chi hộ cá nhân', 0),
    ('OTHER_DEDUCTION'::"RewardPenaltyType", 'Phí làm mất thẻ nhân viên / đồng phục', 1),
    ('OTHER_DEDUCTION'::"RewardPenaltyType", 'Trừ chi phí phát sinh theo thỏa thuận', 2)
)
INSERT INTO "reward_penalty_reasons" ("id", "type", "label", "is_active", "sort_order")
SELECT
  'rpr_default_' || md5(d."type"::text || ':' || lower(btrim(d."label"))),
  d."type",
  btrim(d."label"),
  true,
  d."sort_order"
FROM defaults AS d
WHERE NOT EXISTS (
  SELECT 1
  FROM "reward_penalty_reasons" AS existing
  WHERE existing."type" = d."type"
    AND lower(btrim(existing."label")) = lower(btrim(d."label"))
);
