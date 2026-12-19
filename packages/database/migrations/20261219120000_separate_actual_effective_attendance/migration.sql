-- Item 946 (Stage 2A): Separate Actual vs Effective attendance layers
-- Strictly additive migration: 0 DROP, 0 TRUNCATE, 0 reset, 0 mutation of existing punch timestamps.

-- 1. CreateEnum: AttendanceSessionSource
DO $$ BEGIN
  CREATE TYPE "AttendanceSessionSource" AS ENUM ('ACTUAL_PUNCH', 'ADMIN_EDIT', 'LEGACY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. AlterTable: attendance_sessions (additive columns only)
ALTER TABLE "attendance_sessions"
  ADD COLUMN IF NOT EXISTS "source" "AttendanceSessionSource" NOT NULL DEFAULT 'ACTUAL_PUNCH',
  ADD COLUMN IF NOT EXISTS "editedById" TEXT,
  ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "attendance_sessions_source_idx" ON "attendance_sessions"("source");

-- 3. Safe non-destructive backfill for pre-existing attendance_sessions:
--    - Sessions with an Admin direct-edit/create AuditLog -> ADMIN_EDIT (+ editedById / editedAt)
--    - Else sessions with checkInPhotoUrl or checkOutPhotoUrl -> ACTUAL_PUNCH
--    - Else -> LEGACY (provenance uncertain; never alters checkInAt/checkOutAt/locations)
WITH admin_session_edits AS (
  SELECT DISTINCT ON (al."entityId")
    al."entityId" AS session_id,
    al."actorId" AS edited_by_id,
    al."createdAt" AS edited_at
  FROM "audit_logs" al
  WHERE al."entity" = 'AttendanceSession'
    AND al."entityId" IS NOT NULL
    AND (
      (
        al."action" = 'UPDATE'
        AND al."before" IS NOT NULL
        AND COALESCE(al."after"->>'checkOut', 'false') <> 'true'
      )
      OR (
        al."action" = 'CREATE'
        AND al."after" IS NOT NULL
        AND (al."after" ? 'attendanceId')
      )
    )
  ORDER BY al."entityId", al."createdAt" DESC
)
UPDATE "attendance_sessions" s
SET
  "source" = CASE
    WHEN ae.session_id IS NOT NULL THEN 'ADMIN_EDIT'::"AttendanceSessionSource"
    WHEN s."checkInPhotoUrl" IS NOT NULL OR s."checkOutPhotoUrl" IS NOT NULL THEN 'ACTUAL_PUNCH'::"AttendanceSessionSource"
    ELSE 'LEGACY'::"AttendanceSessionSource"
  END,
  "editedById" = COALESCE(s."editedById", ae.edited_by_id),
  "editedAt" = COALESCE(s."editedAt", ae.edited_at)
FROM (
  SELECT s2."id" AS target_id, ae2.session_id, ae2.edited_by_id, ae2.edited_at
  FROM "attendance_sessions" s2
  LEFT JOIN admin_session_edits ae2 ON ae2.session_id = s2."id"
) ae
WHERE s."id" = ae.target_id;

-- 4. CreateTable: attendance_exception_requests
--    Decouples exception / manual attendance approval requests from attendances & attendance_sessions.
CREATE TABLE IF NOT EXISTS "attendance_exception_requests" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "attendanceId" TEXT,
  "workDate" DATE NOT NULL,
  "action" TEXT NOT NULL DEFAULT 'REVIEW',
  "exceptionType" TEXT NOT NULL,
  "isManualAttendance" BOOLEAN NOT NULL DEFAULT false,
  "appliesTo" TEXT,
  "status" "AttendanceCorrectionStatus" NOT NULL DEFAULT 'PENDING',
  "note" TEXT NOT NULL,
  "reviewNote" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "proposedCheckIn" TIMESTAMP(3),
  "proposedCheckOut" TIMESTAMP(3),
  "proposedCheckIn2" TIMESTAMP(3),
  "proposedCheckOut2" TIMESTAMP(3),
  "workScheduleId" TEXT,
  "workScheduleName" TEXT,
  "workScheduleBranchIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "manualScheduleTimes" JSONB,
  "branchLocationId" TEXT,
  "targetEmployeeId" TEXT,
  "overtimeMinutes" INTEGER,
  "overtimeApprovedMinutes" INTEGER,
  "missingPunchPenalty" DOUBLE PRECISION,
  "evidencePhotoUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "photoUrl" TEXT,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "accuracyMeters" DOUBLE PRECISION,
  "deviceInfo" JSONB,
  "payload" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "attendance_exception_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "attendance_exception_requests_employeeId_workDate_status_idx"
  ON "attendance_exception_requests"("employeeId", "workDate", "status");
CREATE INDEX IF NOT EXISTS "attendance_exception_requests_targetEmployeeId_workDate_status_idx"
  ON "attendance_exception_requests"("targetEmployeeId", "workDate", "status");
CREATE INDEX IF NOT EXISTS "attendance_exception_requests_attendanceId_idx"
  ON "attendance_exception_requests"("attendanceId");
CREATE INDEX IF NOT EXISTS "attendance_exception_requests_status_createdAt_idx"
  ON "attendance_exception_requests"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "attendance_exception_requests_workDate_idx"
  ON "attendance_exception_requests"("workDate");

DO $$ BEGIN
  ALTER TABLE "attendance_exception_requests"
    ADD CONSTRAINT "attendance_exception_requests_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "attendance_exception_requests"
    ADD CONSTRAINT "attendance_exception_requests_attendanceId_fkey"
    FOREIGN KEY ("attendanceId") REFERENCES "attendances"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "attendance_exception_requests"
    ADD CONSTRAINT "attendance_exception_requests_workScheduleId_fkey"
    FOREIGN KEY ("workScheduleId") REFERENCES "work_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "attendance_exception_requests"
    ADD CONSTRAINT "attendance_exception_requests_branchLocationId_fkey"
    FOREIGN KEY ("branchLocationId") REFERENCES "branch_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "attendance_exception_requests"
    ADD CONSTRAINT "attendance_exception_requests_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
