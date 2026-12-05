-- Settings Phase 3 — Stage 5/6:
-- 1. IP brute-force login thresholds on ip_security_settings (defaults match existing constants: 5 attempts / 60 minutes)
-- 2. Attendance incident threshold (default 3) & retroactive approval max days (default 0 = unlimited) on company_settings
-- 100% additive migration with safe defaults preserving existing behavior.

ALTER TABLE "ip_security_settings"
  ADD COLUMN IF NOT EXISTS "maxFailedAttempts" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS "failureWindowMinutes" INTEGER NOT NULL DEFAULT 60;

ALTER TABLE "company_settings"
  ADD COLUMN IF NOT EXISTS "attendanceIncidentThreshold" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "retroactiveApprovalMaxDays" INTEGER NOT NULL DEFAULT 0;
