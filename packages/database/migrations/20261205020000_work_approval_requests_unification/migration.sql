-- Work Approval Requests Unification (Item 88)
-- Extends attendance_correction_requests to cover MISSED_PUNCH, LATE_ARRIVAL,
-- EARLY_LEAVE, OVERTIME, and SCHEDULE_CHANGE with schedule, cross-branch (primary
-- & split-shift second branch), split-shift times, overtime minutes, and multi-photo backfill.

-- CreateEnum
CREATE TYPE "AttendanceCorrectionType" AS ENUM (
    'MISSED_PUNCH',
    'LATE_ARRIVAL',
    'EARLY_LEAVE',
    'OVERTIME',
    'SCHEDULE_CHANGE'
);

-- AlterTable
ALTER TABLE "attendance_correction_requests"
    ADD COLUMN "requestType" "AttendanceCorrectionType" NOT NULL DEFAULT 'MISSED_PUNCH',
    ADD COLUMN "workScheduleId" TEXT,
    ADD COLUMN "branchId" TEXT,
    ADD COLUMN "branchLocationId" TEXT,
    ADD COLUMN "secondBranchId" TEXT,
    ADD COLUMN "secondBranchLocationId" TEXT,
    ADD COLUMN "proposedCheckIn2" TIMESTAMP(3),
    ADD COLUMN "proposedCheckOut2" TIMESTAMP(3),
    ADD COLUMN "overtimeMinutes" INTEGER,
    ADD COLUMN "overtimeApprovedMinutes" INTEGER;

-- Backfill legacy single evidencePhotoUrl into evidencePhotoUrls array when empty
UPDATE "attendance_correction_requests"
SET "evidencePhotoUrls" = ARRAY["evidencePhotoUrl"]
WHERE "evidencePhotoUrl" IS NOT NULL
  AND COALESCE(cardinality("evidencePhotoUrls"), 0) = 0;

-- CreateIndex
CREATE INDEX "attendance_correction_requests_status_createdAt_idx"
    ON "attendance_correction_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "attendance_correction_requests_employeeId_createdAt_idx"
    ON "attendance_correction_requests"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "attendance_correction_requests_branchId_idx"
    ON "attendance_correction_requests"("branchId");

-- CreateIndex
CREATE INDEX "attendance_correction_requests_secondBranchId_idx"
    ON "attendance_correction_requests"("secondBranchId");

-- CreateIndex
CREATE INDEX "attendance_correction_requests_requestType_idx"
    ON "attendance_correction_requests"("requestType");

-- AddForeignKey
ALTER TABLE "attendance_correction_requests"
    ADD CONSTRAINT "attendance_correction_requests_workScheduleId_fkey"
    FOREIGN KEY ("workScheduleId") REFERENCES "work_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction_requests"
    ADD CONSTRAINT "attendance_correction_requests_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction_requests"
    ADD CONSTRAINT "attendance_correction_requests_branchLocationId_fkey"
    FOREIGN KEY ("branchLocationId") REFERENCES "branch_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction_requests"
    ADD CONSTRAINT "attendance_correction_requests_secondBranchId_fkey"
    FOREIGN KEY ("secondBranchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction_requests"
    ADD CONSTRAINT "attendance_correction_requests_secondBranchLocationId_fkey"
    FOREIGN KEY ("secondBranchLocationId") REFERENCES "branch_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_correction_requests"
    ADD CONSTRAINT "attendance_correction_requests_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
